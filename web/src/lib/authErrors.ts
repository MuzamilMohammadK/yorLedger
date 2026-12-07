/**
 * Maps Firebase Auth error codes to plain, user-friendly messages so raw
 * `Firebase: Error (auth/...)` strings never reach the UI.
 */
const AUTH_ERROR_MESSAGES: Record<string, string> = {
  'auth/invalid-credential': 'Incorrect email or password. Please check your details and try again.',
  'auth/wrong-password': 'Incorrect email or password. Please check your details and try again.',
  'auth/user-not-found': 'No account found with this email. Please check the email or register your shop.',
  'auth/invalid-email': 'Please enter a valid email address.',
  'auth/user-disabled': 'This account has been disabled. Please contact support.',
  'auth/too-many-requests': 'Too many failed attempts. Please wait a few minutes or reset your password.',
  'auth/network-request-failed': 'Network error. Please check your internet connection and try again.',
  'auth/popup-closed-by-user': 'Google sign-in was closed before finishing. Please try again.',
  'auth/cancelled-popup-request': 'Google sign-in was canceled. Please try again.',
  'auth/popup-blocked': 'Pop-up was blocked by your browser. Please allow pop-ups and try again.',
  'auth/account-exists-with-different-credential': 'An account already exists with this email using a different sign-in method.',
  'auth/unauthorized-domain': 'Google sign-in is not enabled for this domain yet.',
  'auth/operation-not-allowed': 'This sign-in method is currently disabled.',
  'auth/email-already-in-use': 'An account with this email already exists. Please sign in instead.',
  'auth/weak-password': 'Password should be at least 8 characters.'
};

export function friendlyAuthError(err: unknown, fallback = 'Sign-in failed. Please try again.'): string {
  const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code ?? '') : '';
  if (code && AUTH_ERROR_MESSAGES[code]) return AUTH_ERROR_MESSAGES[code];

  const msg = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  if (msg) {
    // Some Firebase errors omit `code` or wrap `auth/...` inside the message string.
    const match = msg.match(/\((auth\/[a-z0-9-]+)\)/i);
    if (match && AUTH_ERROR_MESSAGES[match[1].toLowerCase()]) {
      return AUTH_ERROR_MESSAGES[match[1].toLowerCase()];
    }
    if (!/^Firebase:\s*Error/i.test(msg)) return msg;
  }
  return fallback;
}
