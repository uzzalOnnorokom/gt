import { Capacitor } from '@capacitor/core';
import { desktop } from './desktop';

// The Android app serves the React build from https://localhost, and the desktop app (src/client/desktop.tsx)
// from examghor-app://app, so both reach the site by its full address and sign requests with a bearer token
// (from POST /auth/google/token, or /auth/desktop/token) instead of a cookie.
export const isNative = Capacitor.isNativePlatform() || desktop !== null;

export const SERVER = desktop?.server ?? 'https://examghor.govt-it-exam.workers.dev';
// The site's web client (GOOGLE_CLIENT_ID in wrangler.jsonc). The phone's Google sign-in issues ID tokens
// for it; the Android client in Google Cloud only vouches for the app's package name and signing key.
const WEB_CLIENT_ID = '549351953862-8ago67ctiesihcl9bhgij3bobtmt3am8.apps.googleusercontent.com';
const TOKEN_KEY = 'examghor.token';

function token() {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function setToken(value: string | null) {
  try {
    if (value) localStorage.setItem(TOKEN_KEY, value);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Without storage the app signs in again next time it opens.
  }
}

/** Sends a request to the site: as is on the web, or to its full address with the app's token. */
export async function serverFetch(path: string, init: RequestInit): Promise<Response> {
  if (!isNative) return fetch(path, { ...init, credentials: 'same-origin' });
  const headers = new Headers(init.headers);
  const current = token();
  if (current) headers.set('authorization', `Bearer ${current}`);
  const response = await fetch(SERVER + path, { ...init, headers, credentials: 'omit' });
  if (response.status === 401) setToken(null);
  return response;
}

let initialized: Promise<typeof import('@capgo/capacitor-social-login')['SocialLogin']> | undefined;

const socialLogin = () => (initialized ??= import('@capgo/capacitor-social-login').then(async ({ SocialLogin }) => {
  await SocialLogin.initialize({ google: { webClientId: WEB_CLIENT_ID } });
  return SocialLogin;
}));

/**
 * Signs in with the Google account on the phone. Returns null when signed in, 'cancelled' when the
 * user closed Google's sheet, or the server's error code ('not_allowed' for an email not on the list).
 */
export async function nativeSignIn(): Promise<string | null> {
  // The desktop app signs in through the browser and hands back the token.
  if (desktop) {
    const result = await desktop.signIn().catch(() => ({ error: 'failed' }) as { token?: string; error?: string });
    if (!result.token) return result.error ?? 'failed';
    setToken(result.token);
    return null;
  }
  let idToken: string | null;
  try {
    const result = await (await socialLogin()).login({ provider: 'google', options: {} });
    idToken = result.provider === 'google' && result.result.responseType === 'online' ? result.result.idToken : null;
  } catch (error) {
    console.warn('Google sign-in did not finish', error);
    return 'cancelled';
  }
  if (!idToken) return 'failed';
  try {
    const response = await fetch(`${SERVER}/auth/google/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ idToken }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) return data.error ?? 'failed';
    setToken(data.token);
    return null;
  } catch {
    return 'offline';
  }
}

export async function nativeSignOut() {
  setToken(null);
  if (desktop) return;
  // Lets the next sign-in pick another Google account.
  await (await socialLogin()).logout({ provider: 'google' }).catch(() => {});
}
