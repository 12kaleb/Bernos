import React from 'react';
import { ShieldCheck, Trash2, X } from 'lucide-react';

interface PrivacyPolicyModalProps {
  isOpen: boolean;
  onClose: () => void;
  isSignedIn: boolean;
  onOpenAccountDeletion?: () => void;
}

export const PrivacyPolicyModal: React.FC<PrivacyPolicyModalProps> = ({
  isOpen,
  onClose,
  isSignedIn,
  onOpenAccountDeletion,
}) => {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="privacy-modal-title"
    >
      <div className="max-h-[88vh] w-full max-w-2xl overflow-y-auto border-2 border-[#101010] bg-[#F1F0EA] p-6 text-[#101010] shadow-2xl sm:p-8">
        <div className="flex items-start justify-between gap-4 border-b border-[#101010]/20 pb-4">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-5 w-5 text-[#101010]" />
            <div>
              <p className="font-mono text-[11px] uppercase tracking-widest text-[#101010]/65">
                DATA &amp; ACCOUNT RIGHTS
              </p>
              <h2
                id="privacy-modal-title"
                className="font-display text-2xl font-black uppercase tracking-tight"
              >
                BERNOS PRIVACY POLICY
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close privacy policy"
            className="border border-[#101010] p-2 hover:bg-[#101010] hover:text-[#F1F0EA]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5 space-y-5 text-sm leading-relaxed">
          <section>
            <h3 className="font-mono text-xs font-bold uppercase tracking-wider">
              1. WHAT WE COLLECT
            </h3>
            <p className="mt-1.5 text-[#101010]/85">
              When you place a studio pickup or courier delivery order, we store your name,
              contact email or phone number, fulfillment branch, shipping address, and pinned
              courier coordinates strictly to prepare and deliver your garments.
            </p>
          </section>

          <section>
            <h3 className="font-mono text-xs font-bold uppercase tracking-wider">
              2. CREDENTIAL &amp; TRACKING PRIVACY
            </h3>
            <p className="mt-1.5 text-[#101010]/85">
              Payment tokens are processed directly by PayPal Braintree or Chapa; Bernos never
              stores raw card numbers. Pickup verification codes are excluded from bulk order
              exports and operational audit logs, and public order tracking masks street-level
              addresses.
            </p>
          </section>

          <section>
            <h3 className="font-mono text-xs font-bold uppercase tracking-wider">
              3. DATA RETENTION RULE
            </h3>
            <p className="mt-1.5 text-[#101010]/85">
              Active order fulfillment records are retained while orders are open and for up to
              24 months for returns, warranty, and accounting compliance unless you delete your
              account earlier. Unconsumed team invitations automatically expire after 72 hours.
            </p>
          </section>

          <section>
            <h3 className="font-mono text-xs font-bold uppercase tracking-wider">
              4. ACCOUNT &amp; DATA DELETION
            </h3>
            <p className="mt-1.5 text-[#101010]/85">
              You may permanently delete your Bernos account from your Account panel at any
              time. Deletion removes your Firebase profile, saved fits, product likes, waitlist
              entry, and permanently anonymizes your name, email, phone, street address, and
              map coordinates across all backend order records.
            </p>
            {onOpenAccountDeletion && (
              <div className="mt-3">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenAccountDeletion();
                  }}
                  className="inline-flex items-center gap-2 border border-[#101010] bg-[#101010] px-4 py-2 font-mono text-xs font-bold uppercase tracking-wider text-[#F1F0EA] hover:bg-[#101010]/85"
                >
                  <Trash2 className="h-3.5 w-3.5 text-[#C1FF00]" />
                  {isSignedIn ? 'MANAGE OR DELETE MY ACCOUNT' : 'SIGN IN TO MANAGE DATA'}
                </button>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
