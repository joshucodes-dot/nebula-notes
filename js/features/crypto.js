// Dark Matter: passphrase-based encryption using the browser's built-in Web Crypto (AES-GCM).
// The passphrase is never stored. If it is forgotten, locked notes cannot be recovered.

const enc = new TextEncoder();
const dec = new TextDecoder();
const VERIFY_TEXT = 'nebula-dark-matter-v1';
const ITERATIONS = 250000;

export function toB64(buf) {
  const b = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return btoa(s);
}
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export const supported = () => !!(globalThis.crypto && crypto.subtle);

export async function deriveKey(passphrase, saltB64) {
  const base = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: fromB64(saltB64), iterations: ITERATIONS, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

export async function encryptText(key, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(text));
  return { iv: toB64(iv), data: toB64(data) };
}

export async function decryptText(key, cipher) {
  const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(cipher.iv) }, key, fromB64(cipher.data));
  return dec.decode(data);
}

// Create a new vault: returns { salt, verifier, key }
export async function createVault(passphrase) {
  const salt = toB64(crypto.getRandomValues(new Uint8Array(16)));
  const key = await deriveKey(passphrase, salt);
  const verifier = await encryptText(key, VERIFY_TEXT);
  return { salt, verifier, key };
}

// Returns the key if the passphrase is right, else null.
export async function unlockVault(passphrase, vault) {
  try {
    const key = await deriveKey(passphrase, vault.salt);
    const text = await decryptText(key, vault.verifier);
    return text === VERIFY_TEXT ? key : null;
  } catch { return null; }
}
