import { HttpError } from './errors';

export function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpError(400, 'invalid_request', 'Body harus berupa objek JSON.');
  }
  return value as Record<string, unknown>;
}

export function requiredString(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > maxLength) {
    throw new HttpError(400, 'invalid_request', `${field} wajib berupa teks (maksimal ${maxLength} karakter).`);
  }
  return value.trim();
}

export function optionalString(value: unknown, field: string, maxLength: number): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.trim().length > maxLength) {
    throw new HttpError(400, 'invalid_request', `${field} harus berupa teks (maksimal ${maxLength} karakter).`);
  }
  return value.trim() || null;
}

export function positiveInteger(value: unknown, field: string, min = 100, max = 1_000_000_000): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new HttpError(400, 'invalid_amount', `${field} harus bilangan bulat antara ${min} dan ${max}.`);
  }
  return value;
}

export function normalizeSlug(value: string): string {
  const slug = value.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 63);
  if (!slug || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(slug)) {
    throw new HttpError(400, 'invalid_slug', 'Slug aplikasi tidak valid.');
  }
  return slug;
}

function isPrivateIpv4(hostname: string): boolean {
  const parts = hostname.split('.');
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part))) return false;
  const octets = parts.map(Number);
  if (octets.some((part) => part < 0 || part > 255)) return true;
  const [a, b, c] = octets;
  return a === 0 || a === 10 || a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && ((b === 0 && (c === 0 || c === 2)) || b === 168 || (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113) || a >= 224;
}

export function validateWebhookUrl(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.length > 2048) {
    throw new HttpError(400, 'invalid_webhook_url', 'URL webhook tidak valid.');
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new HttpError(400, 'invalid_webhook_url', 'URL webhook tidak valid.');
  }
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  const ipLiteral = hostname.includes(':') || /^\d+(?:\.\d+){0,3}$/.test(hostname);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || ipLiteral || !hostname.includes('.') ||
      hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local') ||
      hostname.endsWith('.internal') || isPrivateIpv4(hostname)) {
    throw new HttpError(400, 'invalid_webhook_url', 'Webhook harus memakai HTTPS dan hostname publik tanpa kredensial atau alamat privat.');
  }
  return url.toString();
}

export function validateApplicationWebsiteUrl(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.length > 2048) {
    throw new HttpError(400, 'invalid_application_website_url', 'URL situs aplikasi tidak valid.');
  }
  const input = value.trim();
  if (!input) return null;

  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new HttpError(400, 'invalid_application_website_url', 'URL situs aplikasi tidak valid.');
  }

  let hostname = url.hostname.toLowerCase();
  if (hostname.startsWith('[') && hostname.endsWith(']')) hostname = hostname.slice(1, -1);
  if (hostname.endsWith('.')) hostname = hostname.slice(0, -1);
  const hostnameParts = hostname.split('.');
  const ipLiteral = hostname.includes(':') || (hostnameParts.length <= 4 &&
    hostnameParts.every((part) => part.length > 0 && [...part].every((character) => character >= '0' && character <= '9')));
  const privateSuffixes = ['.localhost', '.local', '.internal', '.home.arpa', '.test', '.example', '.invalid', '.onion', '.arpa'];
  if (url.protocol !== 'https:' || url.username || url.password || url.port || ipLiteral || !hostname.includes('.') ||
      hostname === 'localhost' || privateSuffixes.some((suffix) => hostname.endsWith(suffix)) || isPrivateIpv4(hostname)) {
    throw new HttpError(400, 'invalid_application_website_url', 'Situs aplikasi harus memakai HTTPS dan hostname publik tanpa IP, port khusus, atau alamat privat.');
  }
  return url.origin;
}

export function validateReturnUrl(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.length > 2048) {
    throw new HttpError(400, 'invalid_return_url', 'return_url tidak valid.');
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new HttpError(400, 'invalid_return_url', 'return_url tidak valid.');
  }
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  const ipLiteral = hostname.includes(':') || /^\d+(?:\.\d+){0,3}$/.test(hostname);
  if (url.protocol !== 'https:' || url.username || url.password || ipLiteral || !hostname.includes('.') ||
      hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local') ||
      hostname.endsWith('.internal') || isPrivateIpv4(hostname)) {
    throw new HttpError(400, 'invalid_return_url', 'return_url harus memakai HTTPS dan hostname publik tanpa kredensial atau alamat privat.');
  }
  return url.toString();
}

export function validateCurrency(value: unknown): 'IDR' {
  if (value === undefined || value === null || value === 'IDR') return 'IDR';
  throw new HttpError(400, 'unsupported_currency', 'Saat ini hanya mata uang IDR yang didukung.');
}

export function validateMetadata(value: unknown): Record<string, unknown> | null {
  if (value === undefined || value === null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpError(400, 'invalid_metadata', 'metadata harus berupa objek JSON.');
  }
  const encoded = JSON.stringify(value);
  if (new TextEncoder().encode(encoded).byteLength > 4096) {
    throw new HttpError(400, 'invalid_metadata', 'metadata maksimal 4 KB.');
  }
  return value as Record<string, unknown>;
}
