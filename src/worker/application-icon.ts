import { validateApplicationWebsiteUrl } from './validation';
import type { Env } from './types';

const MAX_HTML_BYTES = 128 * 1024;
const MAX_ICON_BYTES = 256 * 1024;
const MAX_REDIRECTS = 2;
const FETCH_TIMEOUT_MS = 2_000;
const MAX_ICON_CANDIDATES = 3;
const ICON_CACHE_CONTROL = 'public, max-age=600, s-maxage=86400, stale-while-revalidate=3600';
const NO_ICON_CACHE_CONTROL = 'public, max-age=300, s-maxage=600';
const ALLOWED_IMAGE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/x-icon',
  'image/vnd.microsoft.icon',
]);

interface ApplicationIconRow {
  website_url: string | null;
  updated_at: string;
}

interface IconCandidate {
  url: URL;
  size: number;
  priority: number;
  declaredType: string | null;
}

function iconResponse(status: number, cacheControl: string): Response {
  return new Response(null, {
    status,
    headers: {
      'Cache-Control': cacheControl,
      'Cross-Origin-Resource-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function mimeType(response: Response): string {
  return (response.headers.get('content-type') ?? '').split(';', 1)[0].trim().toLowerCase();
}

function allowedDeclaredType(value: string | null): boolean {
  if (!value) return true;
  return ALLOWED_IMAGE_TYPES.has(value.split(';', 1)[0].trim().toLowerCase());
}

async function cancelBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // The upstream may already have closed a redirect or rejected response body.
  }
}

async function fetchFromApplicationSite(url: URL, origin: string, accept: string): Promise<Response | null> {
  let current = new URL(url.toString());
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
    if (current.protocol !== 'https:' || current.origin !== origin || current.username || current.password) return null;
    let response: Response;
    try {
      response = await fetch(current.href, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          accept,
          'user-agent': 'CGS-Payment-Hub-Icon-Fetch/1.0',
        },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
    } catch {
      return null;
    }

    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get('location');
    await cancelBody(response);
    if (!location || redirects === MAX_REDIRECTS) return null;
    try {
      current = new URL(location, current);
    } catch {
      return null;
    }
  }
  return null;
}

async function readBoundedBody(response: Response, maxBytes: number): Promise<Uint8Array | null> {
  const declaredLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    await cancelBody(response);
    return null;
  }
  if (!response.body) return null;

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } catch {
    try {
      await reader.cancel();
    } catch {
      // Ignore cancellation errors after an upstream failure.
    }
    return null;
  } finally {
    reader.releaseLock();
  }

  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

function htmlAttribute(tag: string, name: string): string | null {
  for (const match of tag.matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
    if (match[1].toLowerCase() !== name) continue;
    return (match[2] ?? match[3] ?? match[4] ?? '').replace(/&amp;/gi, '&').trim();
  }
  return null;
}

function resolveSameOriginUrl(value: string, base: URL): URL | null {
  if (!value || value.length > 2048) return null;
  try {
    const url = new URL(value, base);
    if (url.protocol !== 'https:' || url.origin !== base.origin || url.username || url.password) return null;
    url.hash = '';
    return url;
  } catch {
    return null;
  }
}

function parseSizes(value: string | null): number {
  if (!value) return 0;
  const sizes = [...value.matchAll(/(?:^|\s)(\d{1,4})x(\d{1,4})(?=\s|$)/gi)]
    .map((match) => Math.min(Number(match[1]), Number(match[2])))
    .filter((size) => Number.isSafeInteger(size) && size > 0);
  return Math.max(0, ...sizes);
}

function collectHtmlCandidates(html: string, base: URL): { icons: IconCandidate[]; manifests: URL[] } {
  const icons: IconCandidate[] = [];
  const manifests: URL[] = [];
  const tags = html.match(/<link\b[^>]*>/gi) ?? [];
  for (const tag of tags.slice(0, 200)) {
    const rel = (htmlAttribute(tag, 'rel') ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    const href = htmlAttribute(tag, 'href');
    if (!href) continue;
    const url = resolveSameOriginUrl(href, base);
    if (!url) continue;

    if (rel.includes('manifest')) {
      manifests.push(url);
      continue;
    }
    const isIcon = rel.includes('icon');
    const isAppleTouchIcon = rel.some((value) => value.startsWith('apple-touch-icon'));
    if (!isIcon && !isAppleTouchIcon) continue;
    const type = htmlAttribute(tag, 'type');
    const declaredType = type ? type.split(';', 1)[0].trim().toLowerCase() : null;
    if (!allowedDeclaredType(declaredType)) continue;
    icons.push({
      url,
      size: parseSizes(htmlAttribute(tag, 'sizes')),
      priority: isIcon ? 0 : 1,
      declaredType,
    });
  }
  icons.sort((a, b) => b.size - a.size || a.priority - b.priority);
  return { icons, manifests };
}

function collectManifestCandidates(value: unknown, base: URL): IconCandidate[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  const icons = (value as { icons?: unknown }).icons;
  if (!Array.isArray(icons)) return [];
  const candidates: IconCandidate[] = [];
  for (const item of icons.slice(0, 100)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const icon = item as { src?: unknown; sizes?: unknown; type?: unknown };
    if (typeof icon.src !== 'string') continue;
    const url = resolveSameOriginUrl(icon.src, base);
    if (!url) continue;
    const type = typeof icon.type === 'string' ? icon.type.split(';', 1)[0].trim().toLowerCase() : null;
    if (!allowedDeclaredType(type)) continue;
    candidates.push({
      url,
      size: typeof icon.sizes === 'string' ? parseSizes(icon.sizes) : 0,
      priority: 2,
      declaredType: type,
    });
  }
  candidates.sort((a, b) => b.size - a.size);
  return candidates;
}

async function loadRasterIcon(candidate: IconCandidate, siteOrigin: string): Promise<Response | null> {
  const response = await fetchFromApplicationSite(candidate.url, siteOrigin, 'image/png,image/jpeg,image/webp,image/x-icon,image/vnd.microsoft.icon');
  if (!response?.ok) {
    if (response) await cancelBody(response);
    return null;
  }
  const type = mimeType(response);
  if (!ALLOWED_IMAGE_TYPES.has(type) || (candidate.declaredType && candidate.declaredType !== type)) {
    await cancelBody(response);
    return null;
  }
  const bytes = await readBoundedBody(response, MAX_ICON_BYTES);
  if (!bytes?.byteLength) return null;
  return new Response(bytes, {
    status: 200,
    headers: {
      'Cache-Control': ICON_CACHE_CONTROL,
      'Content-Type': type,
      'Cross-Origin-Resource-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

async function loadFirstIcon(candidates: IconCandidate[], siteOrigin: string): Promise<Response | null> {
  for (const candidate of candidates.slice(0, MAX_ICON_CANDIDATES)) {
    const icon = await loadRasterIcon(candidate, siteOrigin);
    if (icon) return icon;
  }
  return null;
}

async function loadManifestCandidates(manifestUrl: URL, base: URL): Promise<IconCandidate[]> {
  const response = await fetchFromApplicationSite(manifestUrl, base.origin, 'application/manifest+json,application/json;q=0.9');
  if (!response?.ok) {
    if (response) await cancelBody(response);
    return [];
  }
  const type = mimeType(response);
  if (type !== 'application/manifest+json' && type !== 'application/json' && type !== 'text/json') {
    await cancelBody(response);
    return [];
  }
  const bytes = await readBoundedBody(response, MAX_HTML_BYTES);
  if (!bytes) return [];
  try {
    // Manifest icon URLs are relative to the manifest file, not the site's homepage.
    return collectManifestCandidates(JSON.parse(new TextDecoder().decode(bytes)), manifestUrl);
  } catch {
    return [];
  }
}

async function discoverIcon(siteOrigin: string): Promise<Response | null> {
  const homepage = new URL('/', siteOrigin);
  const page = await fetchFromApplicationSite(homepage, siteOrigin, 'text/html,application/xhtml+xml;q=0.9');
  let manifests: URL[] = [];
  if (page?.ok && mimeType(page) === 'text/html') {
    const htmlBytes = await readBoundedBody(page, MAX_HTML_BYTES);
    if (htmlBytes) {
      const { icons, manifests: discoveredManifests } = collectHtmlCandidates(new TextDecoder().decode(htmlBytes), homepage);
      manifests = discoveredManifests;
      const icon = await loadFirstIcon(icons, siteOrigin);
      if (icon) return icon;
    }
  } else if (page) {
    await cancelBody(page);
  }

  for (const manifestUrl of manifests.slice(0, 2)) {
    const manifestIcons = await loadManifestCandidates(manifestUrl, homepage);
    const icon = await loadFirstIcon(manifestIcons, siteOrigin);
    if (icon) return icon;
  }

  return loadRasterIcon({ url: new URL('/favicon.ico', homepage), size: 0, priority: 3, declaredType: null }, siteOrigin);
}

function cacheKeyFor(request: Request, appId: string, version: string): Request {
  const origin = new URL(request.url).origin;
  const key = new URL(`/__cgs-cache/application-icons/${encodeURIComponent(appId)}?v=${encodeURIComponent(version)}`, origin);
  return new Request(key, { method: 'GET' });
}

export async function serveApplicationIcon(request: Request, env: Env, appId: string): Promise<Response> {
  const row = await env['bin-pay'].prepare(
    'SELECT website_url, updated_at FROM applications WHERE id = ? AND environment = \'live\' LIMIT 1',
  ).bind(appId).first<ApplicationIconRow>();
  if (!row) return iconResponse(404, NO_ICON_CACHE_CONTROL);

  const requestedVersion = new URL(request.url).searchParams.get('v');
  if (!requestedVersion || requestedVersion !== row.updated_at) return iconResponse(404, 'no-store');

  const cacheKey = cacheKeyFor(request, appId, row.updated_at);
  const iconCache = typeof caches === 'undefined' ? null : caches.default;
  if (iconCache) {
    try {
      const cached = await iconCache.match(cacheKey);
      if (cached) return cached;
    } catch {
      // Cache is an optimization only; the checkout still works without it.
    }
  }

  let icon: Response | null = null;
  if (row.website_url) {
    try {
      const websiteUrl = validateApplicationWebsiteUrl(row.website_url);
      if (websiteUrl) icon = await discoverIcon(websiteUrl);
    } catch {
      // Invalid or unavailable website metadata means the UI uses its initials fallback.
    }
  }

  const response = icon ?? iconResponse(404, NO_ICON_CACHE_CONTROL);
  if (iconCache) {
    try {
      await iconCache.put(cacheKey, response.clone());
    } catch {
      // A failed cache write must not turn a valid image into a checkout failure.
    }
  }
  return response;
}
