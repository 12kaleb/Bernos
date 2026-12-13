import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  updateProfile,
} from 'firebase/auth';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { auth } from '../firebase';
import { isVerifiedFirebaseUser } from '../utils/authVerification';
import {
  consumeTeamInviteToken,
  verifyTeamInviteToken,
  type BackendInviteVerifyResponse,
} from '../utils/backendApi';
import {
  evaluatePasswordPolicy,
  validatePasswordSetInputs,
} from '../utils/passwordPolicy';
import { resolveBranchShortLabel } from '../utils/adminOperations';
import { PasswordRulesChecklist } from './PasswordRulesChecklist';

interface TeamInviteAcceptModalProps {
  inviteToken: string | null;
  onClose: () => void;
  onRefreshUser: () => Promise<void>;
  onOpenAuthSignIn: () => void;
  onOpenStudio: () => void;
}

export function TeamInviteAcceptModal({
  inviteToken,
  onClose,
  onRefreshUser,
  onOpenAuthSignIn,
  onOpenStudio,
}: TeamInviteAcceptModalProps) {
  const [loading, setLoading] = useState(false);
  const [inviteInfo, setInviteInfo] = useState<BackendInviteVerifyResponse | null>(
    null
  );
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  const [existingAccountMode, setExistingAccountMode] = useState(false);
  const [setupCompleted, setSetupCompleted] = useState(false);
  const [emailVerifiedNow, setEmailVerifiedNow] = useState(false);

  const isOpen = Boolean(inviteToken);

  useEffect(() => {
    if (!inviteToken) {
      setInviteInfo(null);
      setPassword('');
      setConfirmPassword('');
      setErrorMessage(null);
      setNoticeMessage(null);
      setExistingAccountMode(false);
      setSetupCompleted(false);
      setEmailVerifiedNow(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setErrorMessage(null);
    setNoticeMessage(null);
    setExistingAccountMode(false);
    setSetupCompleted(false);

    void verifyTeamInviteToken(inviteToken)
      .then((res) => {
        if (!cancelled) {
          setInviteInfo(res);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setInviteInfo({
            valid: false,
            status: 'NOT_FOUND',
            error: 'Could not verify this invitation link. Check your connection and retry.',
          });
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [inviteToken]);

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, onClose]);

  const evaluation = useMemo(
    () => evaluatePasswordPolicy(password, inviteInfo?.email),
    [password, inviteInfo?.email]
  );

  if (!isOpen || !inviteToken) return null;

  const canSubmitNewPassword =
    evaluation.isValid &&
    confirmPassword.length > 0 &&
    password === confirmPassword;

  const handleCreatePasswordSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!inviteInfo?.valid || !inviteInfo.email || !inviteInfo.name || submitting) {
      return;
    }

    if (existingAccountMode) {
      if (!password) {
        setErrorMessage('Enter the password for your existing account or send a password reset email below.');
        return;
      }
      setSubmitting(true);
      setErrorMessage(null);
      setNoticeMessage(null);
      try {
        const cred = await signInWithEmailAndPassword(
          auth,
          inviteInfo.email,
          password
        );
        if (!isVerifiedFirebaseUser(cred.user)) {
          await sendEmailVerification(cred.user, {
            url: window.location.origin,
          }).catch(() => {
            // Optional email verification resend
          });
          setEmailVerifiedNow(false);
          setSetupCompleted(true);
          return;
        }
        const idToken = await cred.user.getIdToken(true);
        const consumed = await consumeTeamInviteToken(inviteToken, idToken);
        await onRefreshUser();
        setEmailVerifiedNow(consumed.emailVerified || isVerifiedFirebaseUser(cred.user));
        setSetupCompleted(true);
      } catch (error) {
        const code =
          typeof error === 'object' && error !== null && 'code' in error
            ? String((error as { code?: unknown }).code)
            : '';
        if (
          code === 'auth/invalid-credential' ||
          code === 'auth/wrong-password'
        ) {
          setErrorMessage(
            'Incorrect password for this existing Firebase account. Use "SEND PASSWORD RESET EMAIL" below to set a new password.'
          );
        } else {
          setErrorMessage(
            error instanceof Error
              ? error.message
              : 'Could not sign in to activate this invitation.'
          );
        }
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const validation = validatePasswordSetInputs({
      password,
      confirmPassword,
      email: inviteInfo.email,
    });
    if (!validation.isValid) {
      setErrorMessage(
        validation.errors.password ||
          validation.errors.confirmPassword ||
          'Please satisfy all password security rules.'
      );
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);
    setNoticeMessage(null);

    try {
      const cred = await createUserWithEmailAndPassword(
        auth,
        inviteInfo.email,
        password
      );
      await updateProfile(cred.user, {
        displayName: inviteInfo.name,
      }).catch(() => {
        // Non-blocking profile update
      });
      await sendEmailVerification(cred.user, {
        url: window.location.origin,
      });

      if (isVerifiedFirebaseUser(cred.user)) {
        const idToken = await cred.user.getIdToken(true);
        const consumed = await consumeTeamInviteToken(inviteToken, idToken);
        await onRefreshUser();
        setEmailVerifiedNow(consumed.emailVerified || isVerifiedFirebaseUser(cred.user));
      } else {
        setEmailVerifiedNow(false);
      }
      setSetupCompleted(true);
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code)
          : '';
      if (code === 'auth/email-already-in-use') {
        setExistingAccountMode(true);
        setErrorMessage(
          'Could not create a new credential for that email. If this email already has a Bernos login, sign in with your password below or send a password reset link.'
        );
      } else if (code === 'auth/weak-password') {
        setErrorMessage('Password is too weak. Satisfy all 7 security rules above.');
      } else if (code === 'auth/operation-not-allowed') {
        setErrorMessage(
          'Email/Password sign-in must be enabled in Firebase Console -> Authentication -> Sign-in method.'
        );
      } else {
        setErrorMessage(
          error instanceof Error
            ? error.message
            : 'Could not activate your team invitation right now.'
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendPasswordReset = async () => {
    if (!inviteInfo?.email || submitting) return;
    setSubmitting(true);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      await sendPasswordResetEmail(auth, inviteInfo.email, {
        url: window.location.href,
      });
      setNoticeMessage(
        `Password reset email sent to ${inviteInfo.email}. Follow the link in your inbox to set a new password, then sign in above.`
      );
    } catch {
      setErrorMessage(
        `Could not send a password reset email to ${inviteInfo.email}. Try again shortly.`
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleCheckVerifiedAndEnter = async () => {
    if (submitting || !inviteToken) return;
    setSubmitting(true);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      await onRefreshUser();
      const verified = isVerifiedFirebaseUser(auth.currentUser);
      setEmailVerifiedNow(verified);
      if (verified && auth.currentUser) {
        const idToken = await auth.currentUser.getIdToken(true);
        await consumeTeamInviteToken(inviteToken, idToken);
        await onRefreshUser();
        onClose();
        onOpenStudio();
      } else {
        setNoticeMessage(
          'Email verification is still pending. Click the verification link Firebase sent to your inbox, then tap refresh again.'
        );
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Could not refresh your Firebase verification status.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendVerification = async () => {
    if (!auth.currentUser || submitting) return;
    setSubmitting(true);
    setErrorMessage(null);
    setNoticeMessage(null);
    try {
      await sendEmailVerification(auth.currentUser, {
        url: window.location.origin,
      });
      setNoticeMessage(`Verification email re-sent to ${auth.currentUser.email}.`);
    } catch {
      setErrorMessage('Could not resend verification email right now. Wait a moment and retry.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[130] bg-[#101010]/75 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="team-invite-modal-title"
    >
      <div className="w-full max-w-[520px] max-h-[92vh] bg-[#F1F0EA] border-2 border-[#101010] shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="bg-[#101010] text-[#F1F0EA] px-5 py-4 flex items-center justify-between gap-3 shrink-0">
          <div>
            <p className="font-body text-[10px] tracking-[0.06em] text-[#C1FF00]">
              BERNOS STUDIO WORKSPACE · INVITATION
            </p>
            <h2
              id="team-invite-modal-title"
              className="mt-0.5 font-display font-black text-[20px] sm:text-[22px] tracking-[-0.03em] text-white"
            >
              {setupCompleted ? 'ACCOUNT READY' : 'SET YOUR TEAM PASSWORD'}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close team invitation modal"
            className="inline-flex items-center gap-1 bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-2.5 py-1.5 font-body text-[11px] tracking-[0.03em] cursor-pointer shrink-0"
          >
            <span>CLOSE</span>
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 sm:p-6 overflow-y-auto flex-1 flex flex-col gap-4">
          {loading ? (
            <div className="py-10 text-center font-body text-[13px] text-[#101010]/75">
              Verifying your invitation link...
            </div>
          ) : !inviteInfo?.valid ? (
            <div className="flex flex-col gap-4">
              <div
                role="alert"
                className="bg-[#fee2e2] border border-[#991b1b]/35 p-4 flex items-start gap-3"
              >
                <AlertTriangle
                  className="w-5 h-5 text-[#991b1b] shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div>
                  <p className="font-body text-[12px] font-semibold text-[#991b1b] tracking-[0.03em]">
                    {inviteInfo?.status === 'CONSUMED'
                      ? 'INVITATION ALREADY USED'
                      : inviteInfo?.status === 'EXPIRED'
                        ? 'INVITATION LINK EXPIRED'
                        : inviteInfo?.status === 'REVOKED'
                          ? 'INVITATION REVOKED OR REPLACED'
                          : 'INVALID INVITATION LINK'}
                  </p>
                  <p className="mt-1 font-body text-[13px] leading-[1.45] text-[#101010]/85">
                    {inviteInfo?.error ||
                      'This invitation link cannot be used. Ask a Bernos Admin to send you a fresh link.'}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-2.5">
                {inviteInfo?.status === 'CONSUMED' && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenAuthSignIn();
                    }}
                    className="flex-1 bg-[#101010] hover:bg-[#262626] text-[#C1FF00] py-3 px-4 font-body text-[12px] tracking-[0.04em] cursor-pointer"
                  >
                    SIGN IN TO ACCOUNT
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 border border-[#101010] bg-white hover:bg-[#101010] hover:text-[#F1F0EA] text-[#101010] py-3 px-4 font-body text-[12px] tracking-[0.04em] cursor-pointer"
                >
                  RETURN TO STOREFRONT
                </button>
              </div>
            </div>
          ) : setupCompleted ? (
            <div className="flex flex-col gap-4">
              <div className="bg-[#101010] text-[#F1F0EA] border-2 border-[#C1FF00] p-4 flex items-start gap-3">
                <CheckCircle2
                  className="w-5 h-5 text-[#C1FF00] shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div>
                  <p className="font-body text-[11px] font-semibold tracking-[0.04em] text-[#C1FF00]">
                    PASSWORD CREATED &amp; INVITATION ACCEPTED
                  </p>
                  <p className="mt-1 font-body text-[13px] leading-[1.45] text-[#F1F0EA]/90">
                    Welcome, <strong>{inviteInfo.name}</strong>. Your{' '}
                    <strong>{inviteInfo.role}</strong> seat at{' '}
                    <strong>
                      {inviteInfo.branchName || resolveBranchShortLabel(inviteInfo.branchId)}
                    </strong>{' '}
                    is ready for <strong>{inviteInfo.email}</strong>.
                  </p>
                </div>
              </div>

              {!emailVerifiedNow ? (
                <div className="bg-[#E8E7E0] border border-[#101010]/20 p-4 flex flex-col gap-3">
                  <div className="flex items-start gap-2.5">
                    <Mail
                      className="w-4 h-4 text-[#101010] shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <p className="font-body text-[12px] leading-[1.45] text-[#101010]/85">
                      Firebase sent a one-click email verification link to{' '}
                      <strong>{inviteInfo.email}</strong>. Verify your email address to activate{' '}
                      <strong>{inviteInfo.role}</strong> permissions in the Studio Workspace.
                    </p>
                  </div>

                  {noticeMessage && (
                    <p
                      role="status"
                      className="font-body text-[12px] text-[#101010] bg-[#C1FF00] border border-[#101010] px-3 py-2"
                    >
                      {noticeMessage}
                    </p>
                  )}

                  {errorMessage && (
                    <p
                      role="alert"
                      className="font-body text-[12px] text-[#991b1b] bg-[#fee2e2] border border-[#991b1b]/30 px-3 py-2"
                    >
                      {errorMessage}
                    </p>
                  )}

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={handleCheckVerifiedAndEnter}
                      className="inline-flex items-center gap-1.5 bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-4 py-2.5 font-body text-[11px] font-semibold tracking-[0.04em] cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>I VERIFIED — UNLOCK STUDIO</span>
                    </button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={handleResendVerification}
                      className="border border-[#101010] bg-white hover:bg-[#101010] hover:text-[#F1F0EA] text-[#101010] px-3.5 py-2.5 font-body text-[11px] tracking-[0.03em] cursor-pointer disabled:opacity-50"
                    >
                      RESEND VERIFY EMAIL
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenStudio();
                  }}
                  className="w-full inline-flex items-center justify-center gap-2 bg-[#101010] hover:bg-[#262626] text-[#C1FF00] py-3.5 px-5 font-body text-[12px] tracking-[0.04em] cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                  <span>ENTER {inviteInfo.role} STUDIO WORKSPACE</span>
                </button>
              )}
            </div>
          ) : (
            <form
              onSubmit={handleCreatePasswordSubmit}
              noValidate
              className="flex flex-col gap-4"
            >
              {/* Invited identity card */}
              <div className="bg-[#E8E7E0] border border-[#101010]/20 p-4 flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="font-body text-[11px] font-semibold tracking-[0.03em] text-[#101010]">
                    {inviteInfo.name?.toUpperCase()}
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="border border-[#101010]/30 bg-white text-[#101010] px-2 py-0.5 font-body text-[10px] font-semibold tracking-[0.04em]">
                      BRANCH: {inviteInfo.branchName || resolveBranchShortLabel(inviteInfo.branchId)}
                    </span>
                    <span className="bg-[#101010] text-[#C1FF00] px-2.5 py-0.5 font-body text-[10px] font-semibold tracking-[0.04em]">
                      ROLE: {inviteInfo.role}
                    </span>
                  </div>
                </div>
                <p className="font-body text-[12px] text-[#101010]/80 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{inviteInfo.email}</span>
                </p>
                <p className="font-body text-[11px] text-[#101010]/70">
                  {inviteInfo.role === 'ADMIN'
                    ? `Branch Admin Access (${inviteInfo.branchName || resolveBranchShortLabel(inviteInfo.branchId)}): manage branch catalog, pricing, branch orders, dispatch & branch team staff.`
                    : `Branch Operations Access (${inviteInfo.branchName || resolveBranchShortLabel(inviteInfo.branchId)}): customer order fulfillment, QR pickup verification, dispatch & SKU stock.`}
                </p>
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

              <div>
                <label
                  htmlFor="invite-new-password"
                  className="block font-body text-[11px] tracking-[0.04em] text-[#101010] mb-1.5"
                >
                  {existingAccountMode ? 'EXISTING ACCOUNT PASSWORD' : 'CREATE STRONG PASSWORD *'}
                </label>
                <div className="relative">
                  <input
                    id="invite-new-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={existingAccountMode ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (errorMessage) setErrorMessage(null);
                    }}
                    placeholder="Min 10 chars, A-Z, a-z, 0-9, symbol"
                    className="w-full bg-white border border-[#101010]/30 focus:border-[#101010] pl-3.5 pr-11 py-2.5 font-body text-[13px] text-[#101010] outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#101010]/65 hover:text-[#101010] cursor-pointer"
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              {!existingAccountMode && (
                <>
                  <div>
                    <label
                      htmlFor="invite-confirm-password"
                      className="block font-body text-[11px] tracking-[0.04em] text-[#101010] mb-1.5"
                    >
                      CONFIRM PASSWORD *
                    </label>
                    <div className="relative">
                      <input
                        id="invite-confirm-password"
                        type={showConfirm ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(e) => {
                          setConfirmPassword(e.target.value);
                          if (errorMessage) setErrorMessage(null);
                        }}
                        placeholder="Re-enter your new password"
                        className="w-full bg-white border border-[#101010]/30 focus:border-[#101010] pl-3.5 pr-11 py-2.5 font-body text-[13px] text-[#101010] outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowConfirm((prev) => !prev)}
                        aria-label={
                          showConfirm ? 'Hide confirm password' : 'Show confirm password'
                        }
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#101010]/65 hover:text-[#101010] cursor-pointer"
                      >
                        {showConfirm ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <PasswordRulesChecklist
                    evaluation={evaluation}
                    password={password}
                    confirmPassword={confirmPassword}
                    showConfirmMatch
                  />
                </>
              )}

              <button
                type="submit"
                disabled={
                  submitting ||
                  (!existingAccountMode && !canSubmitNewPassword) ||
                  (existingAccountMode && password.length < 6)
                }
                className="w-full inline-flex items-center justify-center gap-2 bg-[#101010] hover:bg-[#262626] text-[#C1FF00] py-3.5 px-5 font-body text-[12px] tracking-[0.04em] transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <KeyRound className="w-4 h-4" aria-hidden="true" />
                <span>
                  {submitting
                    ? 'ACTIVATING ACCOUNT...'
                    : existingAccountMode
                      ? 'SIGN IN & ACTIVATE INVITE'
                      : 'SET PASSWORD & ACTIVATE ACCESS'}
                </span>
              </button>

              {existingAccountMode && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleSendPasswordReset}
                    className="font-body text-[11px] underline underline-offset-2 text-[#101010] hover:opacity-75 cursor-pointer"
                  >
                    SEND PASSWORD RESET EMAIL TO {inviteInfo.email}
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      setExistingAccountMode(false);
                      setErrorMessage(null);
                    }}
                    className="font-body text-[11px] text-[#101010]/65 hover:text-[#101010] cursor-pointer"
                  >
                    BACK
                  </button>
                </div>
              )}
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
