import { decryptSecret, encryptSecret } from './crypto';

const SECRET_BUNDLE_MARKER = 'cgs_trakteer_connector_secrets_v1';

export interface TrakteerConnectorSecrets {
  /** Optional secret used only by a separately managed settlement adapter. */
  hmacSecret: string | null;
  /** The native shared token sent in X-Webhook-Token. */
  nativeWebhookToken: string;
}

export async function encryptTrakteerConnectorSecrets(
  secrets: TrakteerConnectorSecrets,
  encryptionKey: string,
): Promise<string> {
  if (secrets.hmacSecret !== null && (secrets.hmacSecret.length < 31 || secrets.hmacSecret.length > 256)) {
    throw new Error('Adapter HMAC secret must be between 31 and 256 characters.');
  }
  if (!secrets.nativeWebhookToken.trim() || secrets.nativeWebhookToken.length > 256) {
    throw new Error('Native Trakteer webhook token must be between 1 and 256 characters.');
  }
  return encryptSecret(JSON.stringify({
    marker: SECRET_BUNDLE_MARKER,
    hmac_secret: secrets.hmacSecret,
    native_webhook_token: secrets.nativeWebhookToken,
  }), encryptionKey);
}

export async function decryptTrakteerConnectorSecrets(
  ciphertext: string,
  encryptionKey: string,
): Promise<TrakteerConnectorSecrets> {
  const plaintext = await decryptSecret(ciphertext, encryptionKey);
  let value: unknown;
  try {
    value = JSON.parse(plaintext);
  } catch {
    // Older installations encrypted one shared secret. Keep it available as
    // both the native token and the optional adapter key without changing it.
    return { hmacSecret: plaintext, nativeWebhookToken: plaintext };
  }

  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { hmacSecret: plaintext, nativeWebhookToken: plaintext };
  }
  const bundle = value as Record<string, unknown>;
  if (bundle.marker !== SECRET_BUNDLE_MARKER) {
    return { hmacSecret: plaintext, nativeWebhookToken: plaintext };
  }

  const hmacSecret = bundle.hmac_secret === null || bundle.hmac_secret === ''
    ? null
    : bundle.hmac_secret;
  if (
    (hmacSecret !== null && (typeof hmacSecret !== 'string' || hmacSecret.length < 31)) ||
    typeof bundle.native_webhook_token !== 'string' || !bundle.native_webhook_token.trim() ||
    bundle.native_webhook_token.length > 256
  ) {
    throw new Error('Stored Trakteer connector credentials are invalid.');
  }
  return {
    hmacSecret: hmacSecret as string | null,
    nativeWebhookToken: bundle.native_webhook_token,
  };
}
