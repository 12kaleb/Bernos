import { Check, Circle } from 'lucide-react';
import type { PasswordEvaluationResult } from '../utils/passwordPolicy';

interface PasswordRulesChecklistProps {
  evaluation: PasswordEvaluationResult;
  password?: string;
  confirmPassword?: string;
  showConfirmMatch?: boolean;
}

export function PasswordRulesChecklist({
  evaluation,
  password = '',
  confirmPassword,
  showConfirmMatch = false,
}: PasswordRulesChecklistProps) {
  const { passedCount, totalCount, strengthLabel, rules } = evaluation;
  const activeSegments =
    strengthLabel === 'STRONG'
      ? 3
      : strengthLabel === 'FAIR'
        ? 2
        : strengthLabel === 'WEAK'
          ? 1
          : 0;

  const confirmMatches =
    Boolean(password) &&
    Boolean(confirmPassword) &&
    password === confirmPassword;

  return (
    <div
      className="bg-[#F8F7F3] border border-[#101010]/20 p-3.5 flex flex-col gap-2.5"
      aria-live="polite"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-body text-[10px] tracking-[0.04em] text-[#101010]/70">
          PASSWORD SECURITY RULES
        </span>
        <span
          className={`px-2 py-0.5 font-body text-[10px] font-semibold tracking-[0.04em] tabular-nums ${
            strengthLabel === 'STRONG'
              ? 'bg-[#C1FF00] text-[#101010] border border-[#101010]'
              : strengthLabel === 'FAIR'
                ? 'bg-[#101010] text-[#F1F0EA]'
                : strengthLabel === 'WEAK'
                  ? 'bg-[#fee2e2] text-[#991b1b] border border-[#991b1b]/30'
                  : 'bg-[#E8E7E0] text-[#101010]/65'
          }`}
        >
          {strengthLabel === 'EMPTY'
            ? `0 / ${totalCount} RULES`
            : `${strengthLabel} · ${passedCount}/${totalCount}`}
        </span>
      </div>

      {/* 3-segment strength bar */}
      <div className="grid grid-cols-3 gap-1.5" aria-hidden="true">
        {[1, 2, 3].map((segment) => {
          const filled = activeSegments >= segment;
          const colorClass = !filled
            ? 'bg-[#101010]/15'
            : activeSegments === 3
              ? 'bg-[#101010]'
              : activeSegments === 2
                ? 'bg-[#101010]/65'
                : 'bg-[#991b1b]';
          return <div key={segment} className={`h-2 ${colorClass}`} />;
        })}
      </div>

      <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-1.5">
        {rules.map((rule) => (
          <li
            key={rule.id}
            className={`flex items-center gap-2 font-body text-[11px] leading-[1.3] ${
              rule.met ? 'text-[#101010] font-medium' : 'text-[#101010]/65'
            }`}
          >
            {rule.met ? (
              <span className="w-4 h-4 bg-[#C1FF00] border border-[#101010] flex items-center justify-center shrink-0">
                <Check className="w-3 h-3 text-[#101010]" aria-hidden="true" />
              </span>
            ) : (
              <span className="w-4 h-4 border border-[#101010]/25 bg-white flex items-center justify-center shrink-0">
                <Circle className="w-2 h-2 text-[#101010]/30" aria-hidden="true" />
              </span>
            )}
            <span>{rule.label}</span>
          </li>
        ))}

        {showConfirmMatch && (
          <li
            className={`sm:col-span-2 flex items-center gap-2 font-body text-[11px] leading-[1.3] pt-1.5 border-t border-[#101010]/10 ${
              confirmMatches ? 'text-[#101010] font-medium' : 'text-[#101010]/65'
            }`}
          >
            {confirmMatches ? (
              <span className="w-4 h-4 bg-[#C1FF00] border border-[#101010] flex items-center justify-center shrink-0">
                <Check className="w-3 h-3 text-[#101010]" aria-hidden="true" />
              </span>
            ) : (
              <span className="w-4 h-4 border border-[#101010]/25 bg-white flex items-center justify-center shrink-0">
                <Circle className="w-2 h-2 text-[#101010]/30" aria-hidden="true" />
              </span>
            )}
            <span>Passwords match</span>
          </li>
        )}
      </ul>
    </div>
  );
}
