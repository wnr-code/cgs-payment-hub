import { HttpError } from './errors';
import type { Env } from './types';

function invalidBaseUrl(): HttpError {
  return new HttpError(
    503,
    'base_url_not_configured',
    'PUBLIC_BASE_URL dan PUBLIC_BASE_URLS harus berisi origin HTTPS yang valid.',
  );
}

function parseOrigin(value: string, production: boolean): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw invalidBaseUrl();
  }
  if (url.username || url.password || url.origin === 'null' || (production && url.protocol !== 'https:')) {
    throw invalidBaseUrl();
  }
  return url.origin;
}

/**
 * Use the requested host only when it is an explicitly configured public origin.
 * This lets both production domains issue same-host checkout URLs without
 * trusting an arbitrary Host header. Unknown hosts fall back to the canonical URL.
 */
export function publicBaseUrlFor(request: Request, env: Env): string {
  const requestUrl = new URL(request.url);
  const localHost = ['localhost', '127.0.0.1', '0.0.0.0'].includes(requestUrl.hostname);
  if (env.ENVIRONMENT === 'development' || localHost) return requestUrl.origin;

  const production = env.ENVIRONMENT !== 'development';
  const configuredBase = env.PUBLIC_BASE_URL?.trim();
  if (!configuredBase) return requestUrl.origin;

  const canonicalOrigin = parseOrigin(configuredBase, production);
  const allowedOrigins = new Set([canonicalOrigin]);
  for (const configuredAlias of (env.PUBLIC_BASE_URLS ?? '').split(/[\n,]/)) {
    const alias = configuredAlias.trim();
    if (alias) allowedOrigins.add(parseOrigin(alias, production));
  }

  return allowedOrigins.has(requestUrl.origin) ? requestUrl.origin : canonicalOrigin;
}
