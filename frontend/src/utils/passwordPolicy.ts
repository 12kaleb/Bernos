export type PasswordRuleId =
  | 'minLength'
  | 'uppercase'
  | 'lowercase'
  | 'number'
  | 'special'
  | 'noSpaces'
  | 'notEmailHandle';

export interface PasswordRuleResult {
  id: PasswordRuleId;
  label: string;
  met: boolean;
}

export type PasswordStrengthLabel = 'EMPTY' | 'WEAK' | 'FAIR' | 'STRONG';

export interface PasswordEvaluationResult {
  isValid: boolean;
  passedCount: number;
  totalCount: number;
  strengthLabel: PasswordStrengthLabel;
  rules: PasswordRuleResult[];
  firstUnmetMessage: string | null;
}

export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 128;

export function extractEmailTokens(email?: string): string[] {
  if (!email) return [];
  const localPart = email.trim().toLowerCase().split('@')[0] ?? '';
  const tokens = new Set<string>();
  const compact = localPart.replace(/[^a-z0-9]/g, '');
  if (compact.length >= 3) {
    tokens.add(compact);
  }
  for (const part of localPart.split(/[^a-z0-9]+/)) {
    if (part.length >= 3) {
      tokens.add(part);
    }
  }
  return Array.from(tokens);
}

export function evaluatePasswordPolicy(
  password: string,
  email?: string
): PasswordEvaluationResult {
  const pw = typeof password === 'string' ? password : '';
  const emailTokens = extractEmailTokens(email);
  const normalizedPwLower = pw.toLowerCase();

  const hasMinLength =
    pw.length >= MIN_PASSWORD_LENGTH && pw.length <= MAX_PASSWORD_LENGTH;
  const hasUppercase = /[A-Z]/.test(pw);
  const hasLowercase = /[a-z]/.test(pw);
  const hasNumber = /[0-9]/.test(pw);
  const hasSpecial = /[^A-Za-z0-9\s]/.test(pw);
  const hasNoSpaces = pw.length > 0 && !/\s/.test(pw);
  const avoidsEmailHandle =
    pw.length > 0 &&
    !emailTokens.some((token) => normalizedPwLower.includes(token));

  const rules: PasswordRuleResult[] = [
    {
      id: 'minLength',
      label: `At least ${MIN_PASSWORD_LENGTH} characters (max ${MAX_PASSWORD_LENGTH})`,
      met: hasMinLength,
    },
    {
      id: 'uppercase',
      label: 'At least 1 uppercase letter (A–Z)',
      met: hasUppercase,
    },
    {
      id: 'lowercase',
      label: 'At least 1 lowercase letter (a–z)',
      met: hasLowercase,
    },
    {
      id: 'number',
      label: 'At least 1 number (0–9)',
      met: hasNumber,
    },
    {
      id: 'special',
      label: 'At least 1 special character (!@#$%^&*)',
      met: hasSpecial,
    },
    {
      id: 'noSpaces',
      label: 'No spaces or whitespace',
      met: hasNoSpaces,
    },
    {
      id: 'notEmailHandle',
      label: 'Does not contain your email handle',
      met: avoidsEmailHandle,
    },
  ];

  const passedCount = rules.filter((r) => r.met).length;
  const totalCount = rules.length;
  const isValid = passedCount === totalCount;

  let strengthLabel: PasswordStrengthLabel = 'EMPTY';
  if (pw.length > 0) {
    if (isValid) {
      strengthLabel = 'STRONG';
    } else if (passedCount >= 4) {
      strengthLabel = 'FAIR';
    } else {
      strengthLabel = 'WEAK';
    }
  }

  const firstUnmet = rules.find((r) => !r.met);

  return {
    isValid,
    passedCount,
    totalCount,
    strengthLabel,
    rules,
    firstUnmetMessage: firstUnmet ? firstUnmet.label : null,
  };
}

export function validatePasswordSetInputs(params: {
  password: string;
  confirmPassword: string;
  email?: string;
}): {
  isValid: boolean;
  errors: { password?: string; confirmPassword?: string };
  evaluation: PasswordEvaluationResult;
} {
  const evaluation = evaluatePasswordPolicy(params.password, params.email);
  const errors: { password?: string; confirmPassword?: string } = {};

  if (!params.password) {
    errors.password = 'Create a password that meets all security rules.';
  } else if (!evaluation.isValid) {
    errors.password =
      evaluation.firstUnmetMessage ||
      'Password does not satisfy all required security rules.';
  }

  if (!params.confirmPassword) {
    errors.confirmPassword = 'Confirm your new password.';
  } else if (params.password !== params.confirmPassword) {
    errors.confirmPassword = 'Passwords do not match.';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
    evaluation,
  };
}

export function buildTeamInviteUrl(origin: string, token: string): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const cleanToken = encodeURIComponent(token.trim());
  return `${cleanOrigin}/?invite=${cleanToken}`;
}

export function extractInviteTokenFromSearch(search: string): string | null {
  if (!search) return null;
  try {
    const params = new URLSearchParams(search);
    const token = params.get('invite')?.trim() ?? '';
    return token.length >= 16 ? token : null;
  } catch {
    return null;
  }
}

export function formatTeamInviteMessage(params: {
  name: string;
  email: string;
  role: 'ADMIN' | 'TEAM';
  branchName?: string;
  inviteUrl: string;
}): string {
  const branchLabel = params.branchName?.trim() || 'Assigned Studio Branch';
  const roleDesc =
    params.role === 'ADMIN'
      ? `BRANCH ADMIN (${branchLabel} — Catalog, orders, courier dispatch & branch team)`
      : `TEAM (${branchLabel} — Customer order fulfillment, QR pickup/dispatch verification & SKU stock)`;

  return [
    `Hi ${params.name},`,
    '',
    `You have been invited to join the BERNOS Studio Workspace as ${roleDesc}.`,
    `Branch: ${branchLabel}`,
    `Account Email: ${params.email}`,
    '',
    'Open your single-use setup link to create your password and activate access:',
    params.inviteUrl,
    '',
    'Password rules: min 10 chars, uppercase, lowercase, number, special character, no spaces.',
  ].join('\n');
}
