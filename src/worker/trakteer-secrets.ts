import { decryptSecret, encryptSecret } from './crypto';

const SECRET_BUNDLE_MARKER = 'cgs_trakteer_connector_secrets_v1';

export interface TrakteerConnectorSecrets {
  hmacSecret: string;
  nativeWebhookToken: string;
}

export async function encryptTrakteerConnectorSecrets(
  secrets: TrakteerConnectorSecrets,
  encryptionKey: string,
): Promise<string> {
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
    // Existing installations encrypted one shared secret. Continue to accept it
    // for both the native acknowledgment token and the trusted adapter's HMAC.
    return { hmacSecret: plaintext, nativeWebhookToken: plaintext };
  }

  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { hmacSecret: plaintext, nativeWebhookToken: plaintext };
  }
  const bundle = value as Record<string, unknown>;
  if (bundle.marker !== SECRET_BUNDLE_MARKER) {
    return { hmacSecret: plaintext, nativeWebhookToken: plaintext };
  }
  if (
    typeof bundle.hmac_secret !== 'string' || bundle.hmac_secret.length < 31 ||
    typeof bundle.native_webhook_token !== 'string' || !bundle.native_webhook_token.trim() ||
    bundle.native_webhook_token.length > 256
  ) {
    throw new Error('Stored Trakteer connector credentials are invalid.');
  }
  return {
    hmacSecret: bundle.hmac_secret,
    nativeWebhookToken: bundle.native_webhook_token,
  };
}
