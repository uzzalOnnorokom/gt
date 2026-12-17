// The offline sign-in code's hash, made on the server when an admin sets a code (migration 0016) and checked
// on the phone. PBKDF2-SHA-256 with a random salt per code; 100,000 rounds is the most Workers allow.
export const OFFLINE_CODE_ROUNDS = 100_000;

const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

export const newOfflineSalt = () => base64(crypto.getRandomValues(new Uint8Array(16)));

/** A random 6-digit code. */
export function newOfflineCode() {
  const [n] = crypto.getRandomValues(new Uint32Array(1));
  return String(n % 1_000_000).padStart(6, '0');
}

export async function offlineCodeHash(email: string, code: string, salt: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(`${email}\n${code}`), 'PBKDF2', false, ['deriveBits']);
  const saltBytes = Uint8Array.from(atob(salt), (ch) => ch.charCodeAt(0));
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes, iterations: OFFLINE_CODE_ROUNDS }, key, 256);
  return base64(new Uint8Array(bits));
}
