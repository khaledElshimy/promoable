// Calls to the Promoable API (server/src/accounts.js), whose address is NEXT_PUBLIC_API_URL at build time.
// The sign-in token is kept in this browser's localStorage and sent as "Authorization: Bearer".

export const API = (process.env.NEXT_PUBLIC_API_URL || '').replace(/\/$/, '');
export const TERMS_VERSION = 'site_terms_2026_12';
const KEY = 'promoable.session';

export const getToken = () => { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } };
export const setToken = (t) => { try { t ? localStorage.setItem(KEY, t) : localStorage.removeItem(KEY); } catch { /* private mode */ } };

// What the client sees for each API error message. Unknown messages are shown as they are.
const MESSAGES = {
  'terms consent is required': 'Please accept the Terms and Privacy Policy.',
  'name is required': 'Please enter your full name.',
  'a valid work email is required': 'Please enter a valid work email.',
  'company is required': 'Please enter your company or agency.',
  'phone must be 7 to 15 digits': 'Please check your phone number, or leave it empty.',
  'password must be at least 10 characters': 'Please choose a password of at least 10 characters.',
  'an account with this email already exists': 'An account with this email already exists. Sign in instead.',
  'wrong email or password': 'Wrong email or password.',
  'too many attempts, try again later': 'Too many tries. Please wait 15 minutes and try again.',
  'sign in required': 'Please sign in again.',
};

export class ApiError extends Error {
  constructor(status, message) { super(MESSAGES[message] || message.charAt(0).toUpperCase() + message.slice(1) + '.'); this.status = status; this.code = message; }
}

export async function api(method, path, body) {
  if (!API) throw new ApiError(0, 'Sign-up is not connected on this copy of the site');
  const headers = { 'Content-Type': 'application/json' };
  const token = getToken();
  if (token) headers.Authorization = 'Bearer ' + token;
  let r;
  try {
    r = await fetch(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  } catch {
    throw new ApiError(0, 'We could not reach Promoable. Check your connection and try again');
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401 && path !== '/auth/login') setToken('');
    throw new ApiError(r.status, j.error || 'something went wrong, please try again');
  }
  return j;
}
