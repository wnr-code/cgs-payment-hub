import { authenticateAdmin, authenticateAppForRotationConfirmation } from './auth';
import { writeAudit } from './audit';
import { decryptSecret, encryptSecret, hmacHex, randomId, randomToken, sha256Hex } from './crypto';
import { HttpError } from './errors';
import { jsonResponse } from './http';
import { publicBaseUrlFor } from './public-url';
import type { Env } from './types';

async function webhookSecretFingerprint(secret: string): Promise<string> {
  return (await hmacHex(secret.trim().replace(/^["']|["']$/g, '').trim(), 'quranku-cgs-webhook')).slice(0, 8);
}

export async function rotateApplicationApiKey(
  request: Request,
  env: Env,
  appId: string,
  requestId: string,
): Promise<Response> {
  const actor = await authenticateAdmin(request, env);
  const application = await env['bin-pay'].prepare(
    "SELECT id FROM applications WHERE id = ? AND environment = 'live' LIMIT 1",
  ).bind(appId).first<{ id: string }>();
  if (!application) throw new HttpError(404, 'application_not_found', 'Aplikasi tidak ditemukan.');

  const now = new Date().toISOString();
  const credentialId = randomId('cred');
  const apiKey = `cgs_live_${randomToken(32)}`;
  const results = await env['bin-pay'].batch([
    env['bin-pay'].prepare(
      `UPDATE application_credentials
       SET revoked_at = ?
       WHERE app_id = ? AND rotation_pending = 1 AND revoked_at IS NULL`,
    ).bind(now, appId),
    env['bin-pay'].prepare(
      `INSERT INTO application_credentials
         (id, app_id, key_prefix, secret_hash, created_at, rotation_pending)
       VALUES (?, ?, ?, ?, ?, 1)`,
    ).bind(credentialId, appId, apiKey.slice(0, 16), await sha256Hex(apiKey), now),
  ]);
  await writeAudit(env, {
    actor,
    action: 'application.api_key.rotation_issued',
    targetType: 'application',
    targetId: appId,
    metadata: { staged_credential_replaced: Number(results[0]?.meta?.changes ?? 0) > 0 },
    requestId,
  });

  return jsonResponse({
    application_id: appId,
    credential_rotation: { status: 'PENDING_CONFIRMATION' },
    credentials: {
      api_key: apiKey,
      note: 'API key pengganti ini hanya ditampilkan sekali. Key lama tetap berlaku sampai backend pelanggan berhasil mengonfirmasi key pengganti.',
    },
    installation: {
      environment_variable: 'CGS_APP_API_KEY_NEXT',
      request_header: 'Authorization: Bearer <CGS_APP_API_KEY_NEXT>',
      confirmation_endpoint: `POST ${publicBaseUrlFor(request, env)}/api/v1/credentials/confirm-rotation`,
    },
  }, 201);
}

export async function confirmApplicationApiKeyRotation(request: Request, env: Env, requestId: string): Promise<Response> {
  const auth = await authenticateAppForRotationConfirmation(request, env);
  if (auth.environment === 'sandbox') {
    throw new HttpError(409, 'sandbox_key_rotation_unsupported', 'Kredensial Sandbox diterbitkan ulang melalui dashboard Sandbox agar key dan secret uji tetap berpasangan.');
  }
  if (!auth.rotationPending) {
    if (auth.rotationConfirmedAt) {
      return jsonResponse({
        application_id: auth.appId,
        credential_rotation: { status: 'CONFIRMED', already_confirmed: true },
      });
    }
    throw new HttpError(409, 'api_key_rotation_not_pending', 'API key ini bukan key pengganti yang menunggu konfirmasi. Key aplikasi tidak diubah.');
  }

  const now = new Date().toISOString();
  const result = await env['bin-pay'].prepare(
    `UPDATE application_credentials
     SET revoked_at = CASE WHEN id = ? THEN revoked_at ELSE ? END,
         rotation_pending = CASE WHEN id = ? THEN 0 ELSE rotation_pending END,
         rotation_confirmed_at = CASE WHEN id = ? THEN ? ELSE rotation_confirmed_at END
     WHERE app_id = ? AND revoked_at IS NULL
       AND EXISTS (
         SELECT 1 FROM application_credentials staged
         WHERE staged.id = ? AND staged.app_id = ?
           AND staged.revoked_at IS NULL AND staged.rotation_pending = 1
       )`,
  ).bind(auth.credentialId, now, auth.credentialId, auth.credentialId, now,
    auth.appId, auth.credentialId, auth.appId).run();
  if ((result.meta?.changes ?? 0) === 0) {
    const current = await env['bin-pay'].prepare(
      'SELECT rotation_confirmed_at FROM application_credentials WHERE id = ? AND app_id = ? AND revoked_at IS NULL LIMIT 1',
    ).bind(auth.credentialId, auth.appId).first<{ rotation_confirmed_at: string | null }>();
    if (current?.rotation_confirmed_at) {
      return jsonResponse({
        application_id: auth.appId,
        credential_rotation: { status: 'CONFIRMED', already_confirmed: true },
      });
    }
    throw new HttpError(409, 'api_key_rotation_not_pending', 'Rotasi key sudah berubah sebelum konfirmasi selesai. Key lama yang masih aktif tidak dicabut.');
  }

  await writeAudit(env, {
    actorType: 'SYSTEM',
    action: 'application.api_key.rotation_confirmed',
    targetType: 'application',
    targetId: auth.appId,
    metadata: { credential_id: auth.credentialId },
    requestId,
  });
  return jsonResponse({
    application_id: auth.appId,
    credential_rotation: { status: 'CONFIRMED', previous_keys_revoked: true },
  });
}

export async function rotateApplicationWebhookSecret(
  request: Request,
  env: Env,
  appId: string,
  requestId: string,
): Promise<Response> {
  const actor = await authenticateAdmin(request, env);
  if (!env.CREDENTIALS_ENCRYPTION_KEY) {
    throw new HttpError(503, 'encryption_not_configured', 'CREDENTIALS_ENCRYPTION_KEY belum dikonfigurasi; whSecret baru tidak dapat disimpan dengan aman.');
  }
  const application = await env['bin-pay'].prepare(
    `SELECT id, webhook_secret_pending_ciphertext FROM applications WHERE id = ? AND environment = 'live' LIMIT 1`,
  ).bind(appId).first<{ id: string; webhook_secret_pending_ciphertext: string | null }>();
  if (!application) throw new HttpError(404, 'application_not_found', 'Aplikasi tidak ditemukan.');

  const secret = `cgs_whsec_${randomToken(32)}`;
  const ciphertext = await encryptSecret(secret, env.CREDENTIALS_ENCRYPTION_KEY);
  const fingerprint = await webhookSecretFingerprint(secret);
  const now = new Date().toISOString();
  await env['bin-pay'].prepare(
    `UPDATE applications
     SET webhook_secret_pending_ciphertext = ?, webhook_secret_pending_created_at = ?,
         webhook_secret_pending_last_tested_at = NULL, webhook_secret_pending_verified_at = NULL,
         webhook_secret_pending_last_test_http_status = NULL, webhook_secret_pending_last_test_latency_ms = NULL,
         webhook_secret_pending_last_test_error = NULL, updated_at = ?
     WHERE id = ?`,
  ).bind(ciphertext, now, now, appId).run();
  await writeAudit(env, {
    actor,
    action: 'application.webhook_secret.rotation_staged',
    targetType: 'application',
    targetId: appId,
    metadata: {
      fingerprint,
      replaced_unconfirmed_candidate: Boolean(application.webhook_secret_pending_ciphertext),
    },
    requestId,
  });

  return jsonResponse({
    application_id: appId,
    rotation: { status: 'STAGED', fingerprint },
    credentials: {
      webhook_secret: secret,
      note: 'whSecret pengganti ditampilkan satu kali. Secret aktif lama tetap digunakan untuk relay sampai kandidat ini lulus tes lalu dikonfirmasi.',
    },
    installation: {
      environment_variable: 'CGS_WH_SECRET_NEXT',
      signature_header: 'X-CGS-Signature',
      timestamp_header: 'X-CGS-Timestamp',
      fingerprint,
    },
  }, 201);
}

export async function confirmApplicationWebhookSecretRotation(
  request: Request,
  env: Env,
  appId: string,
  requestId: string,
): Promise<Response> {
  const actor = await authenticateAdmin(request, env);
  const application = await env['bin-pay'].prepare(
    `SELECT webhook_secret_pending_ciphertext, webhook_secret_pending_verified_at,
            webhook_secret_pending_last_tested_at, webhook_url
     FROM applications WHERE id = ? AND environment = 'live' LIMIT 1`,
  ).bind(appId).first<{
    webhook_secret_pending_ciphertext: string | null;
    webhook_secret_pending_verified_at: string | null;
    webhook_secret_pending_last_tested_at: string | null;
    webhook_url: string | null;
  }>();
  if (!application) throw new HttpError(404, 'application_not_found', 'Aplikasi tidak ditemukan.');
  if (!application.webhook_secret_pending_ciphertext || !application.webhook_secret_pending_verified_at ||
      !application.webhook_secret_pending_last_tested_at || !application.webhook_url) {
    throw new HttpError(409, 'webhook_secret_rotation_not_verified', 'Tes whSecret pengganti harus berhasil untuk URL webhook tersimpan sebelum secret aktif diganti. Secret lama tetap aktif.');
  }
  if (!env.CREDENTIALS_ENCRYPTION_KEY) {
    throw new HttpError(503, 'encryption_not_configured', 'CREDENTIALS_ENCRYPTION_KEY belum dikonfigurasi; rotasi tidak dapat diselesaikan.');
  }

  let fingerprint: string;
  try {
    fingerprint = await webhookSecretFingerprint(await decryptSecret(
      application.webhook_secret_pending_ciphertext,
      env.CREDENTIALS_ENCRYPTION_KEY,
    ));
  } catch {
    throw new HttpError(503, 'webhook_secret_unavailable', 'whSecret pengganti tidak dapat dibaca; secret aktif lama tidak diubah.');
  }
  const now = new Date().toISOString();
  const result = await env['bin-pay'].prepare(
    `UPDATE applications
     SET webhook_secret_ciphertext = webhook_secret_pending_ciphertext,
         webhook_verification_status = 'VERIFIED',
         webhook_last_tested_at = webhook_secret_pending_last_tested_at,
         webhook_verified_at = webhook_secret_pending_verified_at,
         webhook_last_test_http_status = webhook_secret_pending_last_test_http_status,
         webhook_last_test_latency_ms = webhook_secret_pending_last_test_latency_ms,
         webhook_last_test_error = webhook_secret_pending_last_test_error,
         webhook_secret_pending_ciphertext = NULL, webhook_secret_pending_created_at = NULL,
         webhook_secret_pending_last_tested_at = NULL, webhook_secret_pending_verified_at = NULL,
         webhook_secret_pending_last_test_http_status = NULL,
         webhook_secret_pending_last_test_latency_ms = NULL,
         webhook_secret_pending_last_test_error = NULL, updated_at = ?
     WHERE id = ? AND webhook_url = ? AND webhook_secret_pending_ciphertext IS NOT NULL
       AND webhook_secret_pending_verified_at IS NOT NULL
       AND webhook_secret_pending_last_tested_at IS NOT NULL`,
  ).bind(now, appId, application.webhook_url).run();
  if ((result.meta?.changes ?? 0) !== 1) {
    throw new HttpError(409, 'webhook_secret_rotation_not_verified', 'Kandidat secret atau URL berubah setelah tes. Secret lama tetap aktif; tes kandidat kembali sebelum konfirmasi.');
  }
  await writeAudit(env, {
    actor,
    action: 'application.webhook_secret.rotation_confirmed',
    targetType: 'application',
    targetId: appId,
    metadata: { fingerprint },
    requestId,
  });
  return jsonResponse({
    application_id: appId,
    webhook_secret_rotation: { status: 'CONFIRMED', fingerprint },
  });
}
