const encoder = new TextEncoder();

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64ToBytes(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(normalized);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function sha256Hex(value: string | Uint8Array): Promise<string> {
  const bytes = typeof value === 'string' ? encoder.encode(value) : value;
  return bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
}

export async function hmacHex(secret: string, value: string, minimumSecretLength = 32): Promise<string> {
  if (secret.length < minimumSecretLength) throw new Error(`HMAC secret must be at least ${minimumSecretLength} characters.`);
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return bytesToHex(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(value))));
}

export function constantTimeEqual(left: string, right: string): boolean {
  const a = encoder.encode(left);
  const b = encoder.encode(right);
  let diff = a.length ^ b.length;
  const size = Math.max(a.length, b.length);
  for (let i = 0; i < size; i += 1) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

export function constantTimeHexEqual(left: string, right: string): boolean {
  if (!/^[a-f0-9]{64}$/i.test(left) || !/^[a-f0-9]{64}$/i.test(right)) return false;
  return constantTimeEqual(left.toLowerCase(), right.toLowerCase());
}

export async function deriveCheckoutToken(paymentId: string, secret: string): Promise<string> {
  if (secret.length < 32) throw new Error('CHECKOUT_TOKEN_SECRET must be at least 32 characters.');
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(`cgs-checkout:v1:${paymentId}`));
  return bytesToBase64Url(new Uint8Array(signature));
}

export async function encryptSecret(plaintext: string, configuredKey: string): Promise<string> {
  const keyBytes = base64ToBytes(configuredKey);
  if (keyBytes.length !== 32) throw new Error('CREDENTIALS_ENCRYPTION_KEY must decode to exactly 32 bytes.');
  const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(plaintext));
  return `v1:${bytesToBase64Url(iv)}:${bytesToBase64Url(new Uint8Array(ciphertext))}`;
}

export async function decryptSecret(ciphertext: string, configuredKey: string): Promise<string> {
  const [version, encodedIv, encodedCiphertext] = ciphertext.split(':');
  if (version !== 'v1' || !encodedIv || !encodedCiphertext) throw new Error('Unsupported encrypted secret format.');
  const keyBytes = base64ToBytes(configuredKey);
  if (keyBytes.length !== 32) throw new Error('CREDENTIALS_ENCRYPTION_KEY must decode to exactly 32 bytes.');
  const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['decrypt']);
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(encodedIv) },
    key,
    base64ToBytes(encodedCiphertext),
  );
  return new TextDecoder().decode(plaintext);
}

export function randomId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID()}`;
}

export function randomToken(byteLength = 32): string {
  return bytesToBase64Url(crypto.getRandomValues(new Uint8Array(byteLength)));
}
