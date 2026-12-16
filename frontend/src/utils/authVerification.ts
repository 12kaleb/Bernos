import type { BernosAuthUser } from '../supabase';
import { evaluatePasswordPolicy } from './passwordPolicy';

export type AuthProviderKind = 'google' | 'password' | 'phone' | 'unknown';

export function getAuthProviderKind(user: BernosAuthUser | null | undefined): AuthProviderKind {
  if (!user) return 'unknown';
  const ids = user.providerIds ?? [];
  if (ids.includes('google') || ids.includes('google.com')) return 'google';
  if (ids.includes('phone') || (user.phoneNumber && !user.email)) return 'phone';
  if (ids.includes('email') || ids.includes('password') || Boolean(user.email)) return 'password';
  return 'unknown';
}

export function isVerifiedAuthUser(user: BernosAuthUser | null | undefined): boolean {
  if (!user) return false;
  if (user.emailVerified) return true;
  if (typeof user.phoneNumber === 'string' && user.phoneNumber.trim().length >= 7) {
    return true;
  }
  return false;
}

export function isPendingEmailVerification(user: BernosAuthUser | null | undefined): boolean {
  if (!user) return false;
  return Boolean(user.email) && !user.emailVerified && !user.phoneNumber;
}

export function getUserDisplayHandle(user: BernosAuthUser | null | undefined): string {
  if (!user) return 'BERNOS MEMBER';
  const name = user.displayName?.trim();
  if (name) return name;
  const emailPrefix = user.email?.split('@')[0]?.trim();
  if (emailPrefix) return emailPrefix;
  if (user.phoneNumber) return user.phoneNumber;
  return 'BERNOS MEMBER';
}

export function getUserSecondaryContact(user: BernosAuthUser | null | undefined): string {
  if (!user) return '';
  if (user.email) return user.email;
  if (user.phoneNumber) return user.phoneNumber;
  return '';
}

export function normalizeE164Phone(raw: string): string {
  const cleaned = raw.trim().replace(/[^\d+]/g, '');
  if (!cleaned) return '';
  if (cleaned.startsWith('+')) {
    return '+' + cleaned.slice(1).replace(/\+/g, '');
  }
  return '+' + cleaned.replace(/\+/g, '');
}

export function validatePhoneE164(raw: string): string | null {
  const normalized = normalizeE164Phone(raw);
  if (!/^\+[1-9]\d{6,14}$/.test(normalized)) {
    return 'Enter a valid international phone number (e.g. +44 7700 900077 or +1 555 234 5678).';
  }
  return null;
}

export function validateEmailPasswordInputs(params: {
  email: string;
  password: string;
  displayName?: string;
  isSignUp?: boolean;
}): { email?: string; password?: string; displayName?: string } {
  const errors: { email?: string; password?: string; displayName?: string } = {};
  const email = params.email.trim();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errors.email = 'Enter a valid email address.';
  }
  if (params.isSignUp) {
    const policy = evaluatePasswordPolicy(params.password, email);
    if (!params.password) {
      errors.password = 'Create a password that satisfies all security rules.';
    } else if (!policy.isValid) {
      errors.password =
        policy.firstUnmetMessage ||
        'Password does not satisfy all required security rules.';
    }
    const name = params.displayName?.trim() ?? '';
    if (name.length < 2 || name.length > 80) {
      errors.displayName = 'Enter your name (2–80 characters).';
    }
  } else if (!params.password || params.password.length < 6) {
    errors.password = 'Password must be at least 6 characters.';
  }
  return errors;
}
