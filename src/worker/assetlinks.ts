import { HttpError } from './errors';
import { jsonResponse } from './http';
import type { Env } from './types';

const PACKAGE_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/;
const SHA256_FINGERPRINT_PATTERN = /^[A-Fa-f0-9]{2}(?::[A-Fa-f0-9]{2}){31}$/;

export function getAssetLinks(request: Request, env: Env): Response {
  if (request.method.toUpperCase() !== 'GET') {
    throw new HttpError(405, 'method_not_allowed', 'Gunakan GET.');
  }

  const packageName = env.TWA_ANDROID_PACKAGE_NAME?.trim() ?? '';
  const fingerprintConfig = env.TWA_ANDROID_SHA256_CERT_FINGERPRINTS?.trim() ?? '';
  if (!packageName && !fingerprintConfig) return jsonResponse([]);
  if (!packageName || !fingerprintConfig || packageName.length > 255 || !PACKAGE_NAME_PATTERN.test(packageName)) {
    throw new HttpError(503, 'assetlinks_not_configured', 'TWA_ANDROID_PACKAGE_NAME dan fingerprint sertifikat Android belum lengkap atau tidak valid.');
  }

  const fingerprints = [...new Set(fingerprintConfig.split(/[\n,]/).map((value) => value.trim()).filter(Boolean))];
  if (!fingerprints.length || fingerprints.length > 10 || fingerprints.some((value) => !SHA256_FINGERPRINT_PATTERN.test(value))) {
    throw new HttpError(503, 'assetlinks_not_configured', 'Fingerprint SHA-256 harus berformat pasangan heksadesimal yang dipisahkan titik dua.');
  }

  return jsonResponse([{
    relation: ['delegate_permission/common.handle_all_urls'],
    target: {
      namespace: 'android_app',
      package_name: packageName,
      sha256_cert_fingerprints: fingerprints,
    },
  }]);
}
